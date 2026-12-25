'use client'

// V2 sprint, R9: what a product's model can answer beside its draft. Scenarios (the product as it is beside up to three
// named lists of changes), Parameters (named amounts its formulas use), After use (where its kilograms go) and a step that
// also makes something else. Each saves on its own button; Enter never saves.

import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Button, Callout, ConfirmDialog, EmptyState, Segmented } from '@/components/lcapix/ds'
import { Field, Num, Section, Table, Why, usd, ws } from '@/components/lcapix/workspace/ws'

type Data = any
export interface Modelling {
  data: Data | null
  error: string | null
  busy: boolean
  /** One change: true when it was kept. Its answer in words is `said`. */
  act: (action: string, body?: Record<string, unknown>) => Promise<boolean>
  said: string | null
  /** Forget the last answer (another tab opened). */
  clear: () => void
  /** A formula worked out without saving it. */
  tryFormula: (formula: string, inputId: string) => Promise<string>
}

export function useModelling(id: string, revision: number | undefined, reload: () => void): Modelling {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (revision == null) return
    let on = true
    ws.get(`/products/${id}/modelling`).then((d) => { if (on) setData(d) }).catch((e) => { if (on) setError(e.message) })
    return () => { on = false }
  }, [id, revision])
  const act = useCallback(async (action: string, body: Record<string, unknown> = {}) => {
    setBusy(true); setError(null); setSaid(null)
    try {
      const out: any = await ws.post(`/products/${id}/modelling`, { ...body, action, rev: revision })
      setData(out); setSaid(out.said); reload()
      return true
    } catch (e: any) { setError(e.message); return false } finally { setBusy(false) }
  }, [id, revision, reload])
  const tryFormula = useCallback(async (formula: string, inputId: string) => {
    try { return ((await ws.post(`/products/${id}/modelling`, { action: 'try-formula', formula, inputId })) as any).said as string } catch (e: any) { return e.message as string }
  }, [id])
  const clear = useCallback(() => { setSaid(null); setError(null) }, [])
  return { data, error, said, busy, act, clear, tryFormula }
}

const Said = ({ m }: { m: Modelling }) => (
  <>
    {m.error && <div className="ds-callout" role="alert" style={{ marginBottom: 12 }}>{m.error}</div>}
    {m.said && !m.error && <div role="status" className="ds-callout ds-callout--success" style={{ marginBottom: 12 }} data-testid="modelling-said">{m.said}</div>}
  </>
)
const DRAFT = 'Save or discard the open draft first'
const plain = (v: string | null | undefined) => (v == null ? '' : Number(v).toLocaleString('en-US', { maximumFractionDigits: 9 }))
/** An impact to four significant digits, as Results shows it. */
const sci = (v: string) => { const n = Number(v); return n === 0 ? '0' : Math.abs(n) >= 0.001 && Math.abs(n) < 1e6 ? String(Number(n.toPrecision(4))) : n.toExponential(3) }
const pct = (v: string) => `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 6 })}%`
/** A difference with its sign: "+$0.45", "-0.63 kg CO2e", "no change". */
function Diff({ v, unit, trace }: { v: string | null; unit: string; trace?: string }) {
  if (v == null) return <span style={{ color: 'var(--ds-text-3)' }}>not known</span>
  if (Number(v) === 0) return <span style={{ color: 'var(--ds-text-2)' }}>no change</span>
  const up = Number(v) > 0
  return <span style={{ color: up ? 'var(--ds-text)' : 'var(--ds-green-text, var(--ds-text))', fontSize: 13 }}>{up ? '+' : ''}<Num v={v} unit={unit} trace={trace} dp={unit === '$' ? (Math.abs(Number(v)) < 1 ? 4 : 2) : undefined} /></span>
}

// ── Scenarios ────────────────────────────────────────────────────────────────

const WHAT = { amount: 'its amount', price: 'its price', factor: 'its carbon figure', remove: 'leave it out', add: 'add something new' } as const
type What = keyof typeof WHAT

function ChangeForm({ m, library, busy, submit, name, onCancel }: { m: Modelling; library: any[]; busy: boolean; submit: (change: Record<string, unknown>, name: string) => Promise<boolean>; name: boolean; onCancel: () => void }) {
  const [f, setF] = useState({ name: '', inputId: '', what: 'amount' as What, value: '', source: '', own: false, itemId: '', operationId: '', quantity: '' })
  const set = (x: Partial<typeof f>) => setF({ ...f, ...x })
  const line = m.data.lines.find((l: any) => l.id === f.inputId)
  const unit = f.what === 'amount' ? line?.unit : f.what === 'price' ? `$ a ${line?.unit ?? 'unit'}` : `kg CO2e a ${line?.unit ?? 'unit'}`
  const typed = f.what === 'amount' || f.what === 'price' || f.what === 'factor'
  const missing = name && !f.name.trim() ? 'Give the scenario a name'
    : f.what === 'add' ? (!f.itemId || !f.operationId || !f.quantity.trim() ? 'Pick what to add, the step and how much' : undefined)
    : !f.inputId ? 'Pick what changes' : typed && !f.value.trim() ? 'Give the new figure' : (f.what === 'price' || f.what === 'factor') && !f.source.trim() ? 'Say where the figure comes from' : undefined
  return (
    <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }} data-testid="scenario-form">
      {name && <Field label="Name" value={f.name} onChange={(v) => set({ name: v })} width={180} placeholder="Lighter sheet" />}
      <label className="ds-field"><span className="ds-field-label">Change</span>
        <select className="ds-input" style={{ width: 170 }} value={f.what} onChange={(e) => set({ what: e.target.value as What, value: '' })}>
          {(Object.keys(WHAT) as What[]).map((k) => <option key={k} value={k}>{WHAT[k]}</option>)}
        </select></label>
      {f.what === 'add' ? <>
        <label className="ds-field"><span className="ds-field-label">What (from the Library)</span>
          <select className="ds-input" style={{ width: 190 }} value={f.itemId} onChange={(e) => set({ itemId: e.target.value })}><option value="">Choose an item</option>{library.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></label>
        <label className="ds-field"><span className="ds-field-label">At which step</span>
          <select className="ds-input" style={{ width: 150 }} value={f.operationId} onChange={(e) => set({ operationId: e.target.value })}><option value="">Choose a step</option>{m.data.steps.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
        <Field label={`How much (${library.find((l) => l.id === f.itemId)?.unit ?? 'its unit'})`} value={f.quantity} onChange={(v) => set({ quantity: v })} width={90} />
      </> : <>
        <label className="ds-field"><span className="ds-field-label">Of what</span>
          <select className="ds-input" style={{ width: 210 }} value={f.inputId} onChange={(e) => set({ inputId: e.target.value })}>
            <option value="">Choose a part or input</option>
            {m.data.lines.filter((l: any) => f.what === 'amount' || f.what === 'remove' || l.kind !== 'time').map((l: any) => <option key={l.id} value={l.id}>{l.label} ({l.part ? `in ${l.part}` : l.step}{l.perOne ? `, ${plain(l.perOne)} ${l.unit}` : ''})</option>)}
          </select></label>
        {typed && <Field label={`New figure${unit ? `, ${unit}` : ''}`} value={f.value} onChange={(v) => set({ value: v })} width={120} />}
        {(f.what === 'price' || f.what === 'factor') && <Field label="Where it comes from" value={f.source} onChange={(v) => set({ source: v })} width={200} placeholder="a supplier's quote" />}
        {f.what === 'factor' && <label style={{ fontSize: 13, display: 'inline-flex', gap: 6, alignItems: 'center', minHeight: 36 }}><input type="checkbox" checked={f.own} onChange={(e) => set({ own: e.target.checked })} />The supplier&apos;s own figure</label>}
      </>}
      <Button variant="primary" busy={busy} disabled={!!missing} disabledReason={missing} onClick={async () => {
        const change = f.what === 'add' ? { what: 'add', itemId: f.itemId, operationId: f.operationId, quantity: f.quantity } : { what: f.what, inputId: f.inputId, ...(typed ? { value: f.value } : {}), ...(f.source ? { source: f.source } : {}), ...(f.what === 'factor' ? { own: f.own } : {}) }
        if (await submit(change, f.name.trim())) onCancel()
      }}>{name ? 'Save the scenario' : 'Save the change'}</Button>
      <Button onClick={onCancel}>Cancel</Button>
    </div>
  )
}

const CHECK_WORDS = { unit: 'Same unit', method: 'Same method', boundary: 'Same boundary', period: 'Same period' } as const

export function Scenarios({ m, library, per, draft }: { m: Modelling; library: any[]; per: string; draft: boolean }) {
  const [picked, setPicked] = useState<number[] | null>(null)
  const [form, setForm] = useState<null | 'new' | number>(null)
  const [plan, setPlan] = useState<{ id: number; units: string; cost: string } | null>(null)
  const [drop, setDrop] = useState<any | null>(null)
  const [keep, setKeep] = useState('')
  if (!m.data) return <Said m={m} />
  const { base, columns, impacts } = m.data.scenarios
  const shown = (picked ? columns.filter((c: any) => picked.includes(c.id)) : columns).slice(0, 3)
  const on = shown.map((c: any) => c.id)
  const said = (c: any) => c.changes.join('; ')
  const cell = (c: any, v: string | null, d: string | null, unit: string, dp?: number) => (
    <span style={{ display: 'grid', gap: 2 }}>
      {v == null ? <span title={c.why ?? undefined}>No number</span> : <Num v={v} unit={unit} dp={dp} trace={`${c.name}: ${said(c)}`} />}
      {v != null && <Diff v={d} unit={unit} trace={`${c.name} less the product as it is`} />}
    </span>
  )
  const has = (code: string) => [base, ...shown].some((c: any) => Number(c.impacts?.[code] ?? 0) !== 0)
  const dollars = [base, ...shown].some((c: any) => c.cost != null && Math.abs(Number(c.cost)) < 1) ? 4 : 2
  const rows = [
    ['Cost', base.cost == null ? 'No number' : <Num key="b" v={base.cost} unit="$" dp={dollars} />, ...shown.map((c: any) => cell(c, c.cost, c.difference.cost, '$', dollars))],
    ['Climate change', base.carbon == null ? 'No number' : <Num key="b" v={base.carbon} unit="kg CO2e" dp={3} />, ...shown.map((c: any) => cell(c, c.carbon, c.difference.carbon, 'kg CO2e', 3))],
    ...impacts.filter((i: any) => has(i.code)).map((i: any) => [<span key="n">{i.name}<span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{i.unit}</span></span>, <span key="b" className="ds-num">{sci(base.impacts[i.code])}</span>, ...shown.map((c: any) => {
      const v = c.impacts?.[i.code], d = c.difference.impacts?.[i.code]
      return <span key={c.id} style={{ display: 'grid', gap: 2, justifyItems: 'start' }}>
        {v == null ? 'No number' : <span className="ds-num" title={`${c.name}: ${said(c)}`}>{sci(v)}</span>}
        {v == null ? null : <span style={{ fontSize: 12, color: 'var(--ds-text-2)' }}>{d == null ? `difference not known: ${c.impactsWhy}` : Number(d) === 0 ? 'no change' : `${Number(d) > 0 ? '+' : ''}${sci(d)}`}</span>}
      </span>
    })]),
  ]
  const target = plan ? columns.find((c: any) => c.id === plan.id) : null
  return (
    <div data-testid="scenarios">
      <Said m={m} />
      {!columns.length && form !== 'new' && !draft && <EmptyState line={`What if ${per} were made another way? A scenario is a named list of changes, set beside the product as it is. It never changes the product.`} action={<Button variant="primary" onClick={() => setForm('new')}>Make a scenario</Button>} />}
      {form === 'new' && <Section title="A new scenario"><ChangeForm m={m} library={library} busy={m.busy} name onCancel={() => setForm(null)} submit={(change, name) => m.act('scenario', { name, change })} /></Section>}
      {draft && <Section title="Keep the open draft as a scenario" id="keep-draft">
        <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label="Name" value={keep} onChange={setKeep} width={200} />
          <Button busy={m.busy} disabled={!keep.trim()} disabledReason={!keep.trim() ? 'Give the scenario a name' : undefined} onClick={async () => { if (await m.act('scenario', { name: keep, fromDraft: true })) setKeep('') }}>Keep it</Button>
        </div>
      </Section>}
      {columns.length > 0 && <>
        <Section title="Can they be compared?" id="fair" aside={<span>{(['unit', 'method', 'boundary', 'period'] as const).map((k) => {
          const no = shown.filter((c: any) => !c.fair.find((x: any) => x.check === k)?.ok)
          return <span key={k} style={{ marginLeft: 14 }}>{CHECK_WORDS[k]}: <strong>{no.length ? `not for ${no.map((c: any) => c.name).join(', ')}` : 'yes'}</strong></span>
        })}</span>}>
          <Why open={shown.some((c: any) => !c.fair.length || c.fair.some((x: any) => !x.ok))}>
            <Table head={['', ...shown.map((c: any) => c.name)]} rows={(['unit', 'method', 'boundary', 'period'] as const).map((k) => [CHECK_WORDS[k], ...shown.map((c: any) => {
              const f = c.fair.find((x: any) => x.check === k)
              return f ? <span key={c.id}><strong>{f.ok ? 'Yes' : 'No'}</strong><span style={{ display: 'block', fontSize: 12, color: 'var(--ds-text-2)' }}>{f.said}</span></span> : <span key={c.id}>Not worked out</span>
            })])} />
          </Why>
        </Section>
        <Section title={`Side by side, per ${per}`} id="side-by-side" flush aside={form !== 'new' ? <Button size="small" onClick={() => setForm('new')}>Make a scenario</Button> : null}>
          <Table head={['', 'As it is', ...shown.map((c: any) => c.name)]} rows={rows} />
        </Section>
        {shown.filter((c: any) => c.why).map((c: any) => <Callout key={c.id} lead={`${c.name}:`}>{c.why}</Callout>)}
        <Section title="The scenarios" id="scenario-list" flush>
            <Table head={['Shown', 'Scenario', 'What changes', '']} rows={columns.map((c: any) => [
              <input key="p" type="checkbox" aria-label={`Show ${c.name}`} checked={on.includes(c.id)} disabled={!on.includes(c.id) && on.length >= 3} onChange={(e) => setPicked(e.target.checked ? [...on, c.id] : on.filter((x: number) => x !== c.id))} />,
              <strong key="n">{c.name}</strong>,
              <ul key="c" style={{ margin: 0, paddingLeft: 16 }}>{c.changes.map((x: string, n: number) => <li key={n}>{x}{c.changes.length > 1 && c.initiativeId == null ? <> <button type="button" className="ds-link" disabled={m.busy} onClick={() => m.act('scenario-undo', { scenarioId: c.id, n })}>Take out</button></> : null}</li>)}</ul>,
              <span key="a" className="ws-flow-links">
                {c.initiativeId != null ? <a className="ds-link" href="/w/plan">In the plan</a> : <>
                  <button type="button" className="ds-link" onClick={() => setForm(c.id)}>Change more</button>
                  {c.cost != null && <button type="button" className="ds-link" onClick={() => setPlan({ id: c.id, units: m.data.unitsPerYear ?? '', cost: '' })}>Put in the plan</button>}
                  <button type="button" className="ds-link" disabled={draft} title={draft ? DRAFT : undefined} onClick={() => m.act('scenario-draft', { scenarioId: c.id })}>Open as a draft</button>
                  <button type="button" className="ds-link" onClick={() => setDrop(c)}>Remove</button>
                </>}
              </span>,
            ])} />
          {columns.length > 3 && <p style={{ fontSize: 12, color: 'var(--ds-text-2)', padding: '0 20px 12px' }}>Up to three stand beside the product at once.</p>}
        </Section>
        {typeof form === 'number' && <Section title={`Change more in ${columns.find((c: any) => c.id === form)?.name}`}><ChangeForm key={form} m={m} library={library} busy={m.busy} name={false} onCancel={() => setForm(null)} submit={(change) => m.act('scenario-change', { scenarioId: form, change })} /></Section>}
        {plan && target && <Section title={`Put ${target.name} in the plan`} id="to-plan">
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <Field label="Made a year" value={plan.units} onChange={(v) => setPlan({ ...plan, units: v })} width={110} />
            <Field label="Cost to put in place, $" value={plan.cost} onChange={(v) => setPlan({ ...plan, cost: v })} width={150} placeholder="0" />
            <Button variant="primary" busy={m.busy} disabled={!plan.units.trim() || !plan.cost.trim()} disabledReason={!plan.units.trim() ? 'Say how many are made a year' : !plan.cost.trim() ? 'Give what it costs, 0 when nothing' : undefined} onClick={async () => { if (await m.act('scenario-plan', { scenarioId: plan.id, units: plan.units, cost: plan.cost })) setPlan(null) }}>Put it in the plan</Button>
            <Button onClick={() => setPlan(null)}>Cancel</Button>
          </div>
          <p style={{ fontSize: 13, color: 'var(--ds-text-2)', margin: '10px 0 0' }}>Each one saves {usd(String(-Number(target.difference.cost ?? 0)))}. The plan&apos;s carbon total counts energy only: this scenario&apos;s carbon is written on it and is not in that total.</p>
        </Section>}
      </>}
      <ConfirmDialog open={!!drop} title={`Remove ${drop?.name ?? ''}?`} consequence="Its list of changes goes. The product stays as it is." confirmLabel="Remove" busy={m.busy} onCancel={() => setDrop(null)} onConfirm={async () => { await m.act('scenario-remove', { scenarioId: drop.id }); setDrop(null) }} />
    </div>
  )
}

// ── Parameters ───────────────────────────────────────────────────────────────

export function Parameters({ m, draft }: { m: Modelling; draft: boolean }) {
  const empty = { name: '', value: '', unit: '', source: '' }
  const [f, setF] = useState<typeof empty | null>(null)
  if (!m.data) return null
  const list = m.data.parameters as any[]
  const editing = f && list.some((p) => p.name === f.name)
  const uses = f ? list.find((p) => p.name === f.name)?.usedBy ?? [] : []
  return (
    <div style={{ marginTop: 20 }}>
      <Section title="Parameters" id="parameters" aside={!f && list.length ? <Button size="small" onClick={() => setF(empty)}>Add a parameter</Button> : null}>
        <Said m={m} />
        {!list.length && !f && <EmptyState line="A parameter is a named number, such as a length or a scrap rate. Formulas use it, so one change moves every amount that depends on it." action={<Button onClick={() => setF(empty)}>Add a parameter</Button>} />}
        {list.length > 0 && <Table head={['Name', 'Value', 'Unit', 'Where used', 'From', '']} rows={list.map((p) => [
          <strong key="n">{p.name}</strong>, <Num key="v" v={p.value} trace={p.source} />, p.unit ?? '', p.usedBy.join(', ') || 'not used yet', p.source,
          <span key="a" className="ws-flow-links">
            <button type="button" className="ds-link" onClick={() => setF({ name: p.name, value: p.value, unit: p.unit ?? '', source: p.source })}>Change</button>
            {!p.usedBy.length && <button type="button" className="ds-link" disabled={m.busy} onClick={() => m.act('parameter-end', { name: p.name })}>Remove</button>}
          </span>,
        ])} />}
        {f && <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end', flexWrap: 'wrap', marginTop: 12 }} data-testid="parameter-form">
          {editing ? <span style={{ minHeight: 36, display: 'inline-flex', alignItems: 'center', fontWeight: 600 }}>{f.name}</span> : <Field label="Name" value={f.name} onChange={(v) => setF({ ...f, name: v })} width={130} placeholder="scrap" />}
          <Field label="Value" value={f.value} onChange={(v) => setF({ ...f, value: v })} width={100} />
          <Field label="Unit (optional)" value={f.unit} onChange={(v) => setF({ ...f, unit: v })} width={100} />
          <Field label="Where it comes from" value={f.source} onChange={(v) => setF({ ...f, source: v })} width={200} placeholder="the drawing" />
          <Button variant="primary" busy={m.busy} disabled={draft && uses.length > 0} disabledReason={draft && uses.length > 0 ? DRAFT : undefined} onClick={async () => { if (await m.act('parameter', f)) setF(null) }}>Save</Button>
          <Button onClick={() => setF(null)}>Cancel</Button>
          {uses.length > 0 && <span style={{ fontSize: 13, color: 'var(--ds-text-2)' }}>Moves {uses.join(', ')}, and saves a version.</span>}
        </div>}
      </Section>
    </div>
  )
}

/** In a step's panel: an amount worked out by a formula. */
export function FormulaLine({ m, inputId, label, unit, formula, draft }: { m: Modelling; inputId: string; label: string; unit: string; formula: string | null; draft: boolean }) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(formula ?? '')
  const [tried, setTried] = useState<string | null>(null)
  const names = (m.data?.parameters ?? []).map((p: any) => p.name)
  return (
    <div data-testid="formula-line">
      {formula && !open && <div className="ws-source">Worked out: <span className="ds-mono">{formula}</span></div>}
      {!open ? <button type="button" className="ds-link" onClick={() => { setText(formula ?? ''); setTried(null); setOpen(true) }}>{formula ? 'Change the formula' : 'Use a formula'}</button> : (
        <div style={{ display: 'grid', gap: 6 }}>
          <input className="ds-input ds-mono" aria-label={`Formula for ${label}, in ${unit}`} value={text} placeholder="length*width*(1+scrap)" onChange={(e) => { setText(e.target.value); setTried(null) }} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
          <span className="ws-source">{names.length ? `Parameters: ${names.join(', ')}` : 'No parameters yet: add them under Parameters on Inventory.'}</span>
          {tried && <span className="ws-sum" role="status">{tried}{tried.startsWith('It gives') ? ` ${unit}` : ''}</span>}
          {m.error && <span className="ws-noimpact" role="alert">{m.error}</span>}
          <div className="ws-flow-links">
            <Button size="small" onClick={async () => setTried(await m.tryFormula(text, inputId))}>Check it</Button>
            <Button size="small" variant="primary" busy={m.busy} disabled={draft || !text.trim()} disabledReason={draft ? DRAFT : undefined} onClick={async () => { if (await m.act('formula', { inputId, formula: text })) setOpen(false) }}>Save (a new version)</Button>
            <button type="button" className="ds-link" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── After use ────────────────────────────────────────────────────────────────

const ROUTES = [['recycling', 'Recycled'], ['landfill', 'Landfill'], ['burning', 'Burned']] as const
type Row = { share: string; factor: string; source: string; sourceUrl: string; credit: string; creditSource: string }
const NO_ROW: Row = { share: '', factor: '', source: '', sourceUrl: '', credit: '', creditSource: '' }

function SplitForm({ m, part, label, onDone }: { m: Modelling; part: string | null; label: string; onDone: () => void }) {
  const had = (m.data.routes as any[]).filter((r) => r.part === part)
  const [rows, setRows] = useState<Record<string, Row>>(() => Object.fromEntries(ROUTES.map(([k]) => {
    const r = had.find((x) => x.route === k)
    return [k, r ? { share: r.share, factor: r.factor ?? '', source: r.source ?? '', sourceUrl: r.sourceUrl ?? '', credit: r.credit ?? '', creditSource: r.creditSource ?? '' } : NO_ROW]
  })))
  const set = (k: string, x: Partial<Row>) => setRows({ ...rows, [k]: { ...rows[k], ...x } })
  const sum = Math.round(ROUTES.reduce((a, [k]) => a + (Number(rows[k].share) || 0), 0) * 1e6) / 1e6
  const pickMaterial = (name: string) => {
    const t = m.data.materials.find((x: any) => x.name === name)
    if (!t) return
    setRows(Object.fromEntries(ROUTES.map(([k]) => [k, { ...rows[k], factor: t[k] ?? '', source: t[k] == null ? '' : `${m.data.materialsSource.label}: ${name}`, sourceUrl: t[k] == null ? '' : m.data.materialsSource.url }])))
  }
  return (
    <div style={{ display: 'grid', gap: 12 }} data-testid="split-form">
      <strong>{label}</strong>
      <label className="ds-field"><span className="ds-field-label">Fill the carbon from EPA&apos;s published figures for</span>
        <select className="ds-input" style={{ width: 280 }} defaultValue="" onChange={(e) => pickMaterial(e.target.value)}><option value="">Choose a material</option>{m.data.materials.map((x: any) => <option key={x.name}>{x.name}</option>)}</select></label>
      <div>
        <Table head={['Where it goes', 'Share, %', 'kg CO2e a kg', 'Where that comes from', 'Credit, kg CO2e a kg', 'Where the credit comes from']} rows={ROUTES.map(([k, words]) => {
          const box = (field: keyof Row, width: number, what: string) => <input className="ds-input" style={{ width }} aria-label={`${words}: ${what}`} value={rows[k][field]} onChange={(e) => set(k, { [field]: e.target.value, ...(field === 'factor' ? { source: '', sourceUrl: '' } : {}) })} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
          return [words, box('share', 80, 'share in percent'), box('factor', 110, 'carbon'), box('source', 220, 'source'), k === 'landfill' ? '' : box('credit', 100, 'credit'), k === 'landfill' ? '' : box('creditSource', 180, 'credit source')]
        })} />
      </div>
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span data-testid="split-sum" style={{ fontSize: 13, color: sum === 100 ? 'var(--ds-text-2)' : 'var(--ds-danger, #b42318)' }}>The shares add up to {sum}%{sum === 100 ? '' : ': they must add up to 100%'}</span>
        <Button variant="primary" busy={m.busy} disabled={sum !== 100} disabledReason={sum !== 100 ? 'The shares must add up to 100%' : undefined} onClick={async () => { if (await m.act('after-use', { part, rows: ROUTES.map(([k]) => ({ route: k, ...rows[k] })) })) onDone() }}>Save</Button>
        <Button onClick={onDone}>Cancel</Button>
      </div>
    </div>
  )
}

export function AfterUse({ m, per }: { m: Modelling; per: string }) {
  const [open, setOpen] = useState<null | { part: string | null; label: string }>(null)
  const [all, setAll] = useState(false)
  if (!m.data) return null
  const a = m.data.afterUse
  const some = m.data.routes.length > 0
  // The heaviest first; the rest on request, so a long parts list stays readable.
  const heavy = [...a.parts].sort((x: any, y: any) => Number(y.kg) - Number(x.kg))
  const parts = all ? heavy : heavy.slice(0, 8)
  const more = heavy.length > 8 ? <div style={{ padding: '10px 0' }}><button type="button" className="ds-link" onClick={() => setAll(!all)}>{all ? 'Show the eight heaviest parts' : `Show all ${heavy.length} parts`}</button></div> : null
  const total = Number(a.total)
  // A light product's kilograms in five places: 0.4 g is never shown as 0.000.
  const places = total > 0 && total < 0.1 ? 5 : 3
  const shareOf = (kg: string) => (total ? pct(((Number(kg) / total) * 100).toFixed(2)) : '')
  const working = (x: any) => (x.goes ?? []).map((g: any) => `${plain(g.kg)} kg ${g.route} x ${g.factor == null ? 'not known' : plain(g.factor)}`).join(' + ')
  return (
    <div style={{ marginTop: 20 }} data-testid="after-use">
      <Section title="After use" id="after-use-section">
        <Said m={m} />
        {!some && !open && !a.parts.length && a.unknown.length > 0 && <EmptyState line={`No part of ${per} has a weight yet, so there are no kilograms to follow: ${a.unknown.slice(0, 6).join('; ')}${a.unknown.length > 6 ? ` and ${a.unknown.length - 6} more` : ''}.`} action={<Link className="ds-link" href="/w/library">Give a part its weight in the Library</Link>} />}
        {!some && !open && !(!a.parts.length && a.unknown.length > 0) && <EmptyState line={`Where does ${per} go when it is thrown away? Say what share is recycled, put in landfill and burned.`} action={a.parts.length ? <Button onClick={() => setOpen({ part: null, label: 'Every part' })}>Say where it goes</Button> : undefined} />}
        {some && <>
          <Table head={['Where it goes', 'kg', 'Share']} rows={[
            ...ROUTES.map(([k, words]) => [words, <Num key="k" v={a.kg[k]} dp={places} trace={a.parts.filter((x: any) => x.goes?.some((g: any) => g.route === k)).map((x: any) => `${x.label} ${plain(x.goes.find((g: any) => g.route === k).kg)} kg`).join(' + ')} />, shareOf(a.kg[k])]),
            [<strong key="t">{a.unknown.length ? 'The parts that have a weight' : 'All of it'}</strong>, <Num key="k" v={a.routed} dp={places} trace={a.parts.map((x: any) => `${x.label} ${plain(x.kg)} kg`).join(' + ')} />, a.balances ? '100%' : `${plain(a.total)} kg went in`],
          ]} />
          <div className="ds-stats" style={{ margin: '14px 0' }}>
            <span className="ds-stat" data-testid="after-use-carbon">{a.carbon == null ? <><strong>No number</strong> <span className="ds-stat-label">for its carbon: {a.why}</span></> : <><Num v={a.carbon} unit="kg CO2e" dp={3} trace={a.parts.map(working).join(' + ')} /> <span className="ds-stat-label">to treat it, per {per}</span></>}</span>
          </div>
          {a.credit != null && <p style={{ margin: '0 0 12px', fontSize: 13 }} data-testid="after-use-credit">Recycling credit: <Num v={a.credit} unit="kg CO2e" dp={3} trace={a.parts.flatMap((x: any) => (x.goes ?? []).filter((g: any) => g.credit != null).map((g: any) => `${x.label} ${plain(g.kg)} kg x ${plain(g.credit)} (${g.creditSource})`)).join(' + ')} /> that may be saved elsewhere, <strong>not in the total</strong>.</p>}
          <Table head={['Part', 'kg', 'Where it goes', 'kg CO2e', '']} rows={parts.map((x: any) => [
            x.label, <Num key="k" v={x.kg} dp={places} />, x.goes ? x.goes.map((g: any) => `${pct(g.share)} ${g.route}`).join(', ') : 'not said', x.carbon == null ? 'not known' : <Num key="c" v={x.carbon} dp={4} trace={working(x)} />,
            <span key="e" className="ws-flow-links"><button type="button" className="ds-link" onClick={() => setOpen({ part: x.part, label: x.label })}>{x.own ? 'Change' : 'Give it its own split'}</button>{x.own && <button type="button" className="ds-link" disabled={m.busy} onClick={() => m.act('after-use', { part: x.part, clear: true })}>Use the split for every other part</button>}</span>,
          ])} />
          {more}
          <div style={{ marginTop: 10 }}><button type="button" className="ds-link" onClick={() => setOpen({ part: null, label: 'Every other part' })}>Change the split for every other part</button></div>
        </>}
        {open && <div style={{ marginTop: 16 }}><SplitForm key={open.part ?? 'rest'} m={m} part={open.part} label={open.label} onDone={() => setOpen(null)} /></div>}
      </Section>
      {some && a.parts.length > 0 && <Section title="Replace a part, or throw it all away?" id="replace-or-throw" flush>
        <Table head={['', 'Cost', 'kg CO2e', 'Saves against a new one']} rows={[
          [<strong key="w">Throw it away and make another</strong>, <Num key="c" v={a.whole.cost} unit="$" dp={2} />, a.whole.carbon == null ? 'not known' : <Num key="k" v={a.whole.carbon} dp={3} trace="making another, and the old one after use" />, ''],
          ...parts.map((x: any) => a.replace.find((r: any) => r.part === x.part)).map((r: any) => [`Replace ${r.label}`, r.cost == null ? 'not known' : <Num key="c" v={r.cost} unit="$" dp={2} />, r.carbon == null ? 'not known' : <Num key="k" v={r.carbon} dp={3} trace="the new part, and the old part after use" />,
            r.why ? <span key="s">not known: {r.why}</span> : <span key="s"><Num v={r.savesCost} unit="$" dp={2} />{r.savesCarbon == null ? '' : <> and <Num v={r.savesCarbon} unit="kg CO2e" dp={3} /></>}</span>]),
        ]} />
        <div style={{ padding: '0 20px 14px' }}>{a.whole.leftOut.length > 0 && <p data-testid="left-out" style={{ margin: '10px 0 6px', fontSize: 13 }}>Counted so far: no carbon figure for {a.whole.leftOut.slice(0, 6).join(', ')}{a.whole.leftOut.length > 6 ? ` and ${a.whole.leftOut.length - 6} more` : ''}, so a new one carries more than this.</p>}<Why><p style={{ margin: 0 }}>All of that part in one product, at its own price and carbon, and the old part after use. The work of fitting it is not counted, nor are credits.</p></Why></div>
      </Section>}
    </div>
  )
}

// ── This step also makes ─────────────────────────────────────────────────────

const BASIS = { mass: ['massKg', 'kg'], energy: ['energyMj', 'MJ'], value: ['valueUsd', '$'] } as const
type Basis = keyof typeof BASIS

export function CoProducts({ m, operationId, stepName, per, draft }: { m: Modelling; operationId: string; stepName: string; per: string; draft: boolean }) {
  const step = m.data?.steps.find((s: any) => s.id === operationId)
  const now = step?.coProducts ?? null
  const blank = () => ({ basis: (now?.basis ?? 'mass') as Basis, reason: now?.reason ?? '', outputs: (now?.outputs ?? [{ label: per }, { label: '' }]).map((o: any) => ({ label: o.label, massKg: o.massKg ?? '', energyMj: o.energyMj ?? '', valueUsd: o.valueUsd ?? '' })) })
  const [f, setF] = useState<ReturnType<typeof blank> | null>(null)
  if (!step) return null
  const setOut = (n: number, x: Record<string, string>) => setF({ ...f!, outputs: f!.outputs.map((o: any, i: number) => (i === n ? { ...o, ...x } : o)) })
  const [field, unit] = BASIS[f?.basis ?? (now?.basis as Basis) ?? 'mass']
  return (
    <div className="ws-panel-section" data-testid="co-products">
      <span className="ds-section-label">This step also makes</span>
      {!f && now && <div style={{ marginTop: 6, fontSize: 13 }}>
        {now.outputs.map((o: any, n: number) => <div key={n} className="ws-sum">{o.label}: {plain(o[field])} {unit} = {pct(step.shares[n])}</div>)}
        <div className="ws-sum">{step.shares.map((s: string) => pct(s)).join(' + ')} = 100%</div>
        <div className="ws-source">Split by {now.basis}: {now.reason}. It shares everything made up to and with this step.</div>
        <div className="ws-flow-links"><button type="button" className="ds-link" onClick={() => setF(blank())}>Change</button><button type="button" className="ds-link" disabled={m.busy || draft} title={draft ? DRAFT : undefined} onClick={() => m.act('co-products', { operationId, outputs: null })}>It makes nothing else</button></div>
      </div>}
      {!f && !now && <div style={{ marginTop: 6 }}><button type="button" className="ds-link" onClick={() => setF(blank())}>+ Add something else {stepName} makes</button></div>}
      {f && <div style={{ display: 'grid', gap: 10, marginTop: 8 }}>
        <Segmented<Basis> label="Split by" value={f.basis} onChange={(basis) => setF({ ...f, basis })} options={[{ value: 'mass', label: 'Mass' }, { value: 'energy', label: 'Energy' }, { value: 'value', label: 'Value' }]} />
        {f.outputs.map((o: any, n: number) => <div key={n} style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <Field label={n ? 'Also makes' : 'This product'} value={o.label} onChange={(v) => setOut(n, { label: v })} width={150} />
          <Field label={unit} value={o[field]} onChange={(v) => setOut(n, { [field]: v })} width={70} />
          {field !== 'massKg' && <Field label="kg (optional)" value={o.massKg} onChange={(v) => setOut(n, { massKg: v })} width={70} />}
          {n > 1 && <button type="button" className="ds-link" onClick={() => setF({ ...f, outputs: f.outputs.filter((_: any, i: number) => i !== n) })}>Remove</button>}
        </div>)}
        <div><button type="button" className="ds-link" onClick={() => setF({ ...f, outputs: [...f.outputs, { label: '', massKg: '', energyMj: '', valueUsd: '' }] })}>+ One more</button></div>
        <Field label={`Why ${f.basis} is the fair way to split it`} value={f.reason} onChange={(v) => setF({ ...f, reason: v })} width={300} />
        {m.error && <span className="ws-noimpact" role="alert">{m.error}</span>}
        <div className="ws-flow-links">
          <Button size="small" variant="primary" busy={m.busy} disabled={draft} disabledReason={draft ? DRAFT : undefined} onClick={async () => { if (await m.act('co-products', { operationId, ...f })) setF(null) }}>Save (a new version)</Button>
          <button type="button" className="ds-link" onClick={() => setF(null)}>Cancel</button>
        </div>
      </div>}
    </div>
  )
}
