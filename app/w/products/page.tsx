'use client'

// Products: "What do our products cost and emit?" The list with each product's answer, and the ways to start one:
// from a confirmed parts list (with its spec records), from Odoo's four exports, from SAP's entities (dropped or pulled:
// every stated SAP file is read together), from the site's ITAC record, or blank.

import Link from 'next/link'
import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Field, Num, Problem, Question, Table, ws, useWs } from '@/components/lcapix/workspace/ws'
import { PartLists, type Join, type SideList } from '@/components/lcapix/workspace/part-lists'

const NO_CODE = 'no code in the records'
type SortKey = 'name' | 'code' | 'cost' | 'kg'

/** The list as a person sees it, as a CSV file (ID-4): one row a product, the numbers as stored. */
function downloadCsv(rows: any[]) {
  const q = (v: unknown) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t }
  const head = ['code', 'product', 'per', 'version', 'cost_usd', 'cost_covers_mass_pct', 'kg_co2e', 'carbon_covers_mass_pct', 'primary_share_pct', 'check', 'cost_check', 'carbon_check', 'mass_check', 'to_check', 'inputs_not_counted']
  const csv = [head.join(','), ...rows.map((p) => [p.code ?? '', p.name, p.unit ?? '', p.version, p.cost ?? '', p.cost == null ? '' : p.check?.costSharePct ?? '', p.notCounted && Number(p.kg ?? 0) === 0 ? '' : p.kg ?? '', p.kg == null ? '' : p.check?.carbonSharePct ?? '', p.primaryShare ?? '', p.check?.verdict ?? '', p.check?.figures?.cost.verdict ?? '', p.check?.figures?.carbon.verdict ?? '', p.check?.mass.status ?? '', (p.check?.findings ?? []).map((f: any) => f.short).join('; '), p.notCounted].map(q).join(','))].join('\n') + '\n'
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
  const [joins, setJoins] = useState<Join[]>([])
  const [lists, setLists] = useState<SideList[]>([])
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
    try { await ws.post('/products', body); setMode(null); setForm({}); setJoins([]); setLists([]); setError(null); reload() } catch (e: any) { setError(e.message) } finally { setBusy(false) }
  }
  // A file of the kind each place takes (a confirmed BOM, operations, work centres, item prices); any file when none is.
  // `only`: the kinds that fit, and never another file in their place (a parts list is not picked from a year of bills).
  const pick = (key: string, label: string, kind?: string, only?: string[]) => {
    // A workbook read as its tabs is no list itself: each tab is.
    const fit = only ? files.filter((f) => only.includes(f.kind)) : kind ? files.filter((f) => f.kind === kind) : files.filter((f) => f.kind !== 'workbook')
    return (
      <label style={{ display: 'inline-flex', flexDirection: 'column', gap: 4, fontSize: 12, color: 'var(--ds-text-2)' }}>
        {label}
        <select className="ds-input" value={form[key] ?? ''} onChange={(e) => setForm({ ...form, [key]: e.target.value })}>
          <option value="">{only && !fit.length ? 'None on Records yet' : kind && !fit.length ? `No ${kind.replace(/_/g, ' ')} file yet` : 'Choose a file'}</option>
          {(only || fit.length ? fit : files).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
      </label>
    )
  }
  // Until the list arrives it says so: "No products yet" flashed on a company with products (2026-12-10 walkthrough).
  const count = !data ? 'Reading the products' : products.length ? `${products.length} product${products.length === 1 ? '' : 's'}` : 'No products yet'
  return (
    <>
      <Question q="What do our products cost and emit?" actions={<Button variant="primary" onClick={() => setMode('blank')}>New product</Button>} />
      <div className="v2-body v2-body--narrow">
      <div className="v2-col">
        <Problem error={error} onClose={() => setError(null)} />
        <section className="ds-card ds-sec" data-testid="products-list">
        <div className="ds-sec-head"><h2 className="ds-sec-title">{count}</h2></div>
        {all.length > 0 ? <div className="ds-listbar">
            <Field label="Find" value={find} onChange={setFind} width={260} />
            {products.length !== all.length && <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>{`${products.length} of ${all.length} products`}</span>}
            <Button size="small" onClick={() => downloadCsv(products)}>Download CSV</Button>
        </div> : null}
        <div className="ds-sec-body ds-sec-body--flush">
        <Table
          head={[by('code', 'Code'), by('name', 'Product'), 'Per', by('cost', 'Cost'), by('kg', 'kg CO2e'), 'Primary', 'Checks', 'Not counted', '']}
          rows={products.map((p) => [
            p.code ?? <span key="x" style={{ color: 'var(--ds-text-3)' }} title={NO_CODE} aria-label={NO_CODE}>–</span>,
            // MOD-2: each product's own unit (per L, per kg, per piece); every figure on the row is per one of it.
            <Link key="n" className="ds-link" href={`/w/products/${p.id}`} title={`v${p.version}${p.draft ? ', a draft open' : ''}`}>{p.name}</Link>, p.unit ?? '',
            // Money in cents, four places only for a per-piece amount under a dollar (LANG-4).
            // CHK-1: a product whose verdict holds its numbers back (the mass check fails) shows no number until its rows
            // are fixed; a figure that covers part of the product says how much, beside it.
            p.cost == null && p.check?.figures?.cost.said === 'no cost counted' ? <span key="c" style={{ color: 'var(--ds-text-2)' }} title={p.check.said}>not known</span>
              : p.cost == null && p.check ? <span key="c" style={{ color: 'var(--ds-text-2)' }}>no number<Covers what={p.check.figures?.cost.verdict === 'fails' ? p.check.figures.cost.said : null} /></span> : <span key="c"><Num v={p.cost} unit="$" dp={p.cost != null && Math.abs(Number(p.cost)) < 1 ? 4 : 2} /><Covers what={p.check?.coversShort?.cost} quiet={!!p.notCounted} /></span>,
            // Never a silent zero (TR-2): carbon with inputs left out says so instead of a 0.000 that reads as none.
            p.kg == null && p.check ? <span key="k" style={{ color: 'var(--ds-text-2)' }}>no number<Covers what={p.check.figures?.carbon.verdict === 'fails' ? p.check.figures.carbon.said : null} /></span>
              : p.notCounted && (p.kg == null || Number(p.kg) === 0) ? <span key="k" style={{ color: 'var(--ds-text-2)' }}>not counted</span> : <span key="k"><Num v={p.kg} dp={3} /><Covers what={p.check?.coversShort?.carbon} /></span>,
            // EXP-4: the share of the counted carbon on primary figures (the company's own, its suppliers' EPDs or footprints).
            p.primaryShare != null ? <span key="p" title="Share of the counted carbon on primary figures: the company's own records, its suppliers' EPDs or footprints">{p.primaryShare}%</span> : '',
            p.check ? <Checks key="m" check={p.check} /> : '',
            p.notCounted ? `${p.notCounted} input${p.notCounted === 1 ? '' : 's'}` : 'nothing', p.error ?? '',
          ])}
          empty={!data ? 'Reading the products.' : all.length ? 'No product matches that name or code.' : 'Drop a parts list on Records, or start a new product and build it from the Library.'}
        />
        </div>
        </section>
      </div>
      <div className="v2-col">
        {/* The ways to make a product, each its own button as before; the form for the one picked opens under them. */}
        <section className="ds-card ds-sec prod-ways" data-testid="product-ways">
        <div className="ds-sec-head"><h2 className="ds-sec-title">New product</h2></div>
        <div className="prod-way-list">
          <Button onClick={() => setMode('parts-list')}>From a parts list</Button>
          <Button onClick={() => setMode('odoo')}>From BOMs and routings</Button>
          {sapFiles.length ? <Button busy={busy} onClick={() => make({ from: 'sap', files: sapFiles.map((f) => f.id) })}>From SAP ({sapFiles.length} files)</Button> : null}
          {data?.site && <Button busy={busy} onClick={() => make({ from: 'site' })}>{data.site.made?.length ? <span title={data.site.made.join(', ')}>From the site&apos;s production{(() => { const left = data.site.made.filter((n: string) => !all.some((p: any) => p.name === n)); return left.length ? ` (${left.join(', ')})` : '' })()}</span> : 'From the site record'}</Button>}
        </div>
        {mode && (
          <div className="prod-way-form">
            <Field label="Name" value={form.name ?? ''} onChange={(v) => setForm({ ...form, name: v })} width={240} />
            {mode === 'parts-list' && <>{pick('listFileId', 'Parts list (confirmed)', undefined, ['bom', 'distributor_order'])}{pick('specsFileId', 'Spec records (optional)', undefined, ['spec_sheet'])}{form.listFileId ? <PartLists key={form.listFileId} listFileId={form.listFileId} name={form.name ?? ''} onChange={setJoins} onLists={setLists} /> : null}</>}
            {mode === 'odoo' && <>{pick('boms', 'BOMs (with a product column)', 'bom')}{pick('operations', 'Operations (optional)', 'routing')}{pick('workCentres', 'Work centre rates (optional)', 'work_centers')}{pick('items', 'Item prices (optional)', 'item_master')}
              <p style={{ fontSize: 12, color: 'var(--ds-text-2)', width: '100%', margin: 0 }}>An ERP's exports (Odoo's four) or the plant's own sheets, once their columns are confirmed on Records. Without operations the time is not counted; without rates or prices it is not priced, and each product says so.</p></>}
            <Button variant="primary" busy={busy} onClick={() => make({ from: mode, ...form, ...(mode === 'parts-list' ? { joins, lists } : {}) })}>Make the product</Button>
            <Button onClick={() => { setMode(null); setForm({}); setJoins([]); setLists([]) }}>Cancel</Button>
            {mode !== 'blank' && !files.length && <p style={{ fontSize: 12, color: 'var(--ds-text-2)', width: '100%' }}>Drop and confirm the files on Records first.</p>}
          </div>
        )}
        </section>
      </div>
      </div>
    </>
  )
}

/** CHK-1 beside a figure: the share of the product it covers, when it does not cover every input. */
function Covers({ what, quiet }: { what?: string | null; quiet?: boolean }) {
  // 2026-12-11 writing cut: its first clause beside the figure ("4 of 6 inputs"), the whole of it on hover; quiet when
  // the row's Not counted already says how many inputs are left out (only the hover then).
  if (what && quiet) return <span title={what} aria-label={what} style={{ fontSize: 11, color: 'var(--ds-text-2)' }}> ·</span>
  return what ? <span style={{ display: 'block', fontSize: 11, color: 'var(--ds-text-2)' }} title={what}>{what.split(/[,;:]/)[0]}</span> : null
}

type RowCheck = {
  verdict: string; said: string
  figures?: { cost: { verdict: string; said: string }; carbon: { verdict: string; said: string } }
  findings: Array<{ verdict: string; short: string; said: string }>
  passed?: Array<{ short: string; said: string }>
}
/**
 * CHK-1 on a list row: the verdict in a word and how many findings (2026-12-11 writing cut; it showed each figure's
 * verdict and the findings in a few words each); on hover, every finding in full, the ones that pass too (G3-4).
 */
function Checks({ check }: { check: RowCheck }) {
  const colour = check.verdict === 'fails' ? 'var(--ds-danger, #b42318)' : check.verdict === 'passes' ? undefined : 'var(--ds-text-2)'
  const open = check.findings.filter((f) => (check.verdict === 'fails' ? f.verdict === 'fails' : true))
  const title = [...check.findings.map((f) => f.said), ...(check.passed ?? []).map((f) => `Passes: ${f.said}`)].join('\n') || check.said
  // 2026-12-11 writing cut: the verdict and how many findings; each finding in full on hover.
  return <span title={title} style={{ color: colour }}>{check.verdict}{open.length ? `, ${open.length} to check` : ''}</span>
}
