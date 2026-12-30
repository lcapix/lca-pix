'use client'

// Results, R8: the saved product read by another impact method: one method at a time, two side by side, or beside
// another product by the same method. A view only: it changes no figure and no version. Methods are never added together.

import { useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { Num, Panel, Problem, Table, Why, useWs, ws } from '@/components/lcapix/workspace/ws'

const USUAL = 'TRACI 2.1 with IPCC AR6'
/** A total to four significant digits, as the usual categories show it. */
const four = (v: string | null) => {
  if (v == null) return 'not known'
  const n = Number(v)
  return n === 0 ? '0' : Math.abs(n) >= 0.001 && Math.abs(n) < 1e6 ? String(Number(n.toPrecision(4))) : n.toExponential(3)
}
const many = (n: number) => n.toLocaleString('en-US')

export function MethodResults({ id, unsaved, usual }: { id: string; unsaved: boolean; usual: React.ReactNode }) {
  const [method, setMethod] = useState<string>(USUAL)
  const [beside, setBeside] = useState('')
  const [other, setOther] = useState('')
  const list = useWs<any>('/products')
  const first = useWs<any>(`/products/${id}/method?m=${encodeURIComponent(method)}${other ? `&with=${encodeURIComponent(other)}` : ''}`)
  const second = useWs<any>(beside && beside !== method ? `/products/${id}/method?m=${encodeURIComponent(beside)}` : null)
  const methods: string[] = first.data?.methods ?? [USUAL]
  const others: any[] = (list.data?.products ?? []).filter((p: any) => p.id !== id)
  const asked = first.data?.view?.method === method ? first.data : null
  const two = beside && beside !== method && second.data?.view?.method === beside ? second.data.view : null
  return (
    <div style={{ display: 'grid', gap: 12 }} data-testid="method-results">
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <Pick label="Impact method" value={method} onChange={(m) => { setMethod(m); if (m === beside) setBeside('') }} options={methods.map((m) => [m, m])} />
        <Pick label="Side by side with" value={beside} onChange={(m) => { setBeside(m); if (m) setOther('') }} options={[['', 'No other method'], ...methods.filter((m) => m !== method).map((m): [string, string] => [m, m])]} />
        {others.length > 0 && <Pick label="Compare with a product" value={other} onChange={(p) => { setOther(p); if (p) setBeside('') }} options={[['', 'No other product'], ...others.map((p): [string, string] => [p.id, p.name])]} />}
      </div>
      <Problem error={first.error ?? second.error} />
      {beside && <p style={{ margin: 0, fontSize: 13 }}>Each method has its own categories, units and factors: read each on its own. Figures from two methods are never added or compared.</p>}
      {unsaved && method !== USUAL && <p style={{ margin: 0, fontSize: 13 }}>This reads the saved version: your unsaved changes are not in it.</p>}
      {method === USUAL && usual}
      <div style={{ display: 'grid', gap: 12, gridTemplateColumns: two ? 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))' : 'minmax(0, 1fr)' }}>
        {asked && (method !== USUAL || two || asked.with) && <OneMethod id={id} view={asked.view} against={asked.with} />}
        {asked && method === USUAL && !two && !asked.with && <NoFactor id={id} view={asked.view} />}
        {two && <OneMethod id={id} view={two} />}
      </div>
    </div>
  )
}

function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: Array<[string, string]> }) {
  return (
    <label style={{ display: 'grid', gap: 4, fontSize: 13, color: 'var(--ds-text-2)' }}>{label}
      <select className="ds-input" value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
    </label>
  )
}

function OneMethod({ id, view, against }: { id: string; view: any; against?: { name: string; view: any } }) {
  const warned = view.categories.filter((c: any) => c.warn)
  const short = [view.held ? 'this product' : '', against?.view.held ? against.name : ''].filter(Boolean)
  if (short.length) return (
    <Panel><div data-testid={`method-${view.method}`}><strong style={{ fontSize: 13 }}>{view.method}</strong><p style={{ margin: '4px 0 0', fontSize: 13 }} data-testid="method-held">No totals yet for {short.join(' and ')}. {view.held ?? against!.view.held}</p><NoFactor id={id} view={view} /></div></Panel>
  )
  return (
    <Panel>
      <div data-testid={`method-${view.method}`}>
        <strong style={{ fontSize: 13 }}>{view.method}</strong>
        <p style={{ margin: '4px 0', fontSize: 13, color: 'var(--ds-text-2)' }}>Version {view.version}. {view.publisher}.{view.climateAt ? ` Climate at ${view.climateAt}.` : ''}</p>
        <Table
          head={['Category', 'Per one', ...(against ? [against.name] : []), 'Unit', 'Emissions with no factor']}
          rows={view.categories.map((c: any, n: number) => [
            `${c.label}${c.warn ? ' *' : ''}`,
            c.code === 'gwp' && view.method === USUAL ? <Num key="v" v={c.value} dp={4} /> : <span key="v">{four(c.value)}{c.code === 'gwp' && <Beside view={view} />}</span>,
            ...(against ? [<span key="w">{four(against.view.categories[n].value)}{c.code === 'gwp' && <Beside view={against.view} />}</span>] : []),
            c.unit, many(c.noFactor),
          ])}
        />
        {warned.map((c: any) => <p key={c.code} style={{ margin: '6px 0 0', fontSize: 12 }}>* {c.label}: {c.warn}</p>)}
        {view.leftOut.length > 0 && <p style={{ margin: '6px 0 0', fontSize: 13 }} data-testid="method-left-out">Not in these figures, because the factor in use has no result by this method: {view.leftOut.join('; ')}.</p>}
        {against && against.view.leftOut.length > 0 && <p style={{ margin: '6px 0 0', fontSize: 13 }}>Not in {against.name}&apos;s: {against.view.leftOut.join('; ')}.</p>}
        <NoFactor id={id} view={view} />
        {(view.note || view.acknowledgement) && <Why id={`method-why-${view.method}`} label="About this method"><p style={{ margin: 0 }}>{view.note}</p>{view.acknowledgement ? <p style={{ margin: '6px 0 0' }}>{view.acknowledgement}</p> : null}</Why>}
      </div>
    </Panel>
  )
}

/** Carbon the climate figure leaves out, in a few words under the figure itself: 4.8 beside 12.2 must not read as an error. */
function Beside({ view }: { view: any }) {
  return view.beside ? <span data-testid="climate-beside" style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)', minWidth: 130, maxWidth: 220, whiteSpace: 'normal' }}>{view.beside}</span> : null
}

/** How many emissions a method has no factor for, and which: they count for nothing in its figures. */
function NoFactor({ id, view }: { id: string; view: any }) {
  const [shown, setShown] = useState<{ code: string; names: string[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (!view.emissions) return null
  const open = (code: string) => ws.get(`/products/${id}/method?m=${encodeURIComponent(view.method)}&missing=${encodeURIComponent(code)}`).then((d: any) => { setShown({ code, names: d.names }); setError(null) }).catch((e: Error) => setError(e.message))
  const label = shown ? (shown.code === 'all' ? 'any category' : view.categories.find((c: any) => c.code === shown.code)?.label) : ''
  return (
    <div style={{ marginTop: 8, fontSize: 13 }} data-testid="no-factor">
      <p style={{ margin: 0 }}>{many(view.inNone)} of the {many(view.emissions)} emissions and resources behind this product have no factor in any {view.method} category, so they count for nothing here.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', marginTop: 6 }}>
        <Button size="small" onClick={() => open('all')}>Show which</Button>
        <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>or for one category
          <select className="ds-input" value={shown && shown.code !== 'all' ? shown.code : ''} onChange={(e) => e.target.value && open(e.target.value)}>
            <option value="">choose</option>{view.categories.map((c: any) => <option key={c.code} value={c.code}>{c.label} ({many(c.noFactor)})</option>)}
          </select>
        </label>
        {shown && <Button size="small" onClick={() => setShown(null)}>Hide</Button>}
      </div>
      <Problem error={error} />
      {shown && <div style={{ maxHeight: 220, overflow: 'auto', marginTop: 6 }} tabIndex={0} aria-label={`No factor in ${label}`}><p style={{ margin: 0 }}>No factor in {label}: {shown.names.join('; ')}.</p></div>}
    </div>
  )
}
