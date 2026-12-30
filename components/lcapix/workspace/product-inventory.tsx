'use client'

// Inventory, ported from the education V1 (Shreya, 2026-12-10): the steps on the left; on the right one table of every
// input grouped by step, each as amount x factor = carbon and amount x price = cost, with the step's own costs (its time
// times its place's rates) under its inputs. Amounts are changed in place; a change goes into the product's draft and
// nothing is saved until Save on the draft bar.

import { Fragment, useState } from 'react'
import { Button } from '@/components/lcapix/ds'
import { stepName } from '@/lib/ui/format'
import { TIER_COLOURS, TIER_LABEL } from '@/lib/workspace/tier-layout'
import { isHeldTotal, NOT_HELD, type Held } from '@/lib/workspace/held'
import { known } from '@/lib/workspace/known'
import { placeOf, stepEntries } from '@/lib/workspace/step-tree'
import { carbonLine, costLine } from '@/components/lcapix/workspace/product-step-panel'
import type { InputResult, ProductResult } from '@/lib/model/types'

type Edit = (action: string, args: Record<string, unknown>) => void
const COLS = 5
import { Why } from '@/components/lcapix/workspace/ws'
const usd = (v: string | null | undefined) => (v == null ? 'not counted' : `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(Number(v)) < 1 ? 4 : 2 })}`)
const kgs = (v: string | null | undefined) => (v == null ? 'not counted' : `${Number(v).toLocaleString('en-US', { maximumFractionDigits: 3 })} kg`)
const amount = (i: InputResult) => (i.coProduct ? `${Number(i.coProduct.share)}% by ${i.coProduct.basis}` : i.quantity == null ? 'not known' : `${Number(i.quantity).toLocaleString('en-US', { maximumFractionDigits: 6 })} ${i.unit === 'tkm' ? 't*km' : i.unit}`)
// Each source opens its record where it has one, as the Drivers tab's did (parity, 2026-12-10).
type Src = { label: string; url?: string | null }
const link = (s: Src) => (s.url ? <a className="ds-link" href={s.url} title="Open the record this was read from">{s.label}</a> : <>{s.label}</>)
function From({ i }: { i: InputResult }) {
  const parts: [string, Src | string][] = []
  if (i.factor) parts.push(['factor', i.factor.source])
  if (i.price) parts.push(['price', i.price.source])
  if (i.quantitySource) parts.push(['amount', i.quantitySource])
  if (i.math?.place) parts.push(['from its place', i.math.place])
  if (!parts.length) return <>no source</>
  // 2026-12-11 writing cut: the sources behind one "Sources" fold a row, each in full when opened.
  return <Why label="Sources">{parts.map(([k, s], n) => <span key={k}>{n ? '; ' : ''}{k}: {typeof s === 'string' ? s : link(s)}</span>)}</Why>
}

function Row({ i, line, per, busy, edit, own }: { i: InputResult; line: any | null; per: string; busy: boolean; edit: Edit; own?: boolean }) {
  const was = i.quantity ?? ''
  const [value, setValue] = useState(was)
  const editable = line && !line.leg && !i.made
  return (
    <tr className={own ? 'ws-inv-costrow' : undefined} data-testid={own ? 'inv-own-cost' : 'inv-flow'}>
      <td>{i.label}{line?.formula ? <span className="ws-inv-math ws-inv-muted">worked out: {line.formula}</span> : null}{i.notCounted.length ? <span className="ws-noimpact">{i.notCounted.join('; ')}</span> : null}</td>
      <td>
        {editable ? (
          <span style={{ display: 'inline-flex', gap: 4, alignItems: 'center', flexWrap: 'wrap' }}>
            <input className="ds-input ws-amount" inputMode="decimal" aria-label={`${i.label}, amount in ${line.unit} per ${per}`} value={value} placeholder="not known" onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault() }} />
            <span className="ds-mono" style={{ fontSize: 12 }}>{line.unit}</span>
            {value !== was && <Button size="small" busy={busy} onClick={() => edit('setQuantity', { inputId: i.inputId, quantity: value, perOne: true })}>Put in the draft</Button>}
          </span>
        ) : <span className="ds-mono">{amount(i)}</span>}
      </td>
      <td><span className="ws-inv-math">{carbonLine(i).replace(/^Carbon: /, '')}</span></td>
      <td><span className="ws-inv-math">{costLine(i).replace(/^Cost: /, '')}</span></td>
      <td><span className="ws-inv-math ws-inv-muted"><From i={i} /></span></td>
    </tr>
  )
}

export function ProductInventory({ result, lines, per, busy, edit, onOpenStep, held = NOT_HELD }: {
  /** What the product's checks hold back: a step that is all of it shows no figure either. */
  held?: Held
  result: ProductResult
  /** Every recipe line of the model being edited, by id (the product's and its made parts'). */
  lines: Map<string, any>
  per: string
  busy: boolean
  edit: Edit
  /** Opens a step's panel on As made. */
  onOpenStep: (key: string) => void
}) {
  const entries = stepEntries(result)
  const [only, setOnly] = useState<string | null>(null)
  const shown = only ? entries.filter((e) => e.key === only) : entries
  const count = (e: (typeof entries)[number]) => e.flows.length + e.rates.length + e.made.length
  return (
    <div className="ws-inv" data-testid="inventory">
      <div className="ws-inv-side">
        <nav className="ws-slimtree" aria-label="The steps">
          <div style={{ padding: '4px 8px 10px' }}>
            <span className="ds-section-label">The steps</span>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--ds-text-2)' }}>Pick a step to see only what it uses.</p>
          </div>
          <button type="button" aria-pressed={only == null} onClick={() => setOnly(null)}>
            <span style={{ flex: 1, fontWeight: 600 }}>All steps</span>
            <span className="ds-mono">{entries.length}</span>
          </button>
          {entries.map((e) => {
            const c = TIER_COLOURS.operation
            return (
              <button key={e.key} type="button" aria-pressed={only === e.key} style={{ paddingLeft: 8 + e.depth * 16 }} onClick={() => setOnly(e.key)} title={e.part ? `In ${e.part} (${TIER_LABEL.subprocess.toLowerCase()})` : undefined}>
                <span className="ws-swatch" style={{ background: c.fill, borderColor: c.border }} aria-hidden />
                <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{stepName(e.op)}</span>
                <span className="ds-mono" style={{ color: 'var(--ds-text-3)', minWidth: 14, textAlign: 'right' }}>{count(e)}</span>
              </button>
            )
          })}
        </nav>
      </div>
      <section className="ds-card" aria-label="What each step uses" style={{ overflow: 'auto' }}>
        <table className="ds-table ws-inv-table">
          <thead>
            <tr>
              <th scope="col">Input</th>
              <th scope="col">Amount per {per}</th>
              <th scope="col">Carbon: amount x factor</th>
              <th scope="col">Cost: amount x price</th>
              <th scope="col">From</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <Fragment key={e.key}>
                <tr className="ws-inv-steprow" data-testid="inv-step">
                  <th scope="rowgroup" colSpan={COLS}>
                    <span style={{ display: 'flex', gap: 12, alignItems: 'baseline', flexWrap: 'wrap' }}>
                      <button type="button" className="ds-link" onClick={() => onOpenStep(e.key)}>{stepName(e.op)}</button>
                      <span style={{ fontWeight: 400, color: 'var(--ds-text-2)' }}>{e.part ? `in ${e.part}` : ''}{placeOf(e.op) ? `${e.part ? ', ' : ''}at ${placeOf(e.op)}` : ''}</span>
                      <span className="ds-mono" style={{ marginLeft: 'auto', fontWeight: 600 }}>{!known('cost', e.op) ? 'cost not known' : isHeldTotal(held, result, e.op, 'cost') ? 'cost not ready' : usd(e.op.cost)} · {!known('kg', e.op) ? 'carbon not known' : isHeldTotal(held, result, e.op, 'kg') ? 'carbon not ready' : `${kgs(e.op.kg)} CO2e`}</span>
                    </span>
                  </th>
                </tr>
                {e.flows.map((i) => <Row key={`${i.inputId}:${i.quantity}`} i={i} line={lines.get(i.inputId) ?? null} per={per} busy={busy} edit={edit} />)}
                {e.made.map((m) => (
                  <tr key={m.inputId} data-testid="inv-made">
                    <td>{m.label}<span className="ws-inv-math ws-inv-muted">{TIER_LABEL.subprocess}, made here: its own steps are listed above</span></td>
                    <td><span className="ds-mono">{amount(m)}</span></td>
                    <td><span className="ws-inv-math">{known('kg', m) ? `${kgs(m.kg)} CO2e from its steps` : 'carbon not known'}</span></td>
                    <td><span className="ws-inv-math">{known('cost', m) ? `${usd(m.cost)} from its steps` : 'cost not known'}</span></td>
                    <td />
                  </tr>
                ))}
                {e.time && (
                  <tr className="ws-inv-costrow" data-testid="inv-time">
                    <td>Time at this step{e.time.notCounted.length ? <span className="ws-noimpact">{e.time.notCounted.join('; ')}</span> : null}</td>
                    <td><span className="ds-mono">{amount(e.time)}</span></td>
                    <td><span className="ws-inv-math ws-inv-muted">drives its rates and its place&apos;s energy</span></td>
                    <td />
                    <td><span className="ws-inv-math ws-inv-muted">{e.time.quantitySource?.label ?? ''}</span></td>
                  </tr>
                )}
                {e.rates.map((i) => <Row key={i.inputId} i={i} line={null} per={per} busy={busy} edit={edit} own />)}
                {!e.flows.length && !e.made.length && !e.rates.length && (
                  <tr><td colSpan={COLS} style={{ color: 'var(--ds-text-3)' }}>Nothing on this step yet: open it to add what it uses.</td></tr>
                )}
              </Fragment>
            ))}
            {!only && result.unallocated.length > 0 && (
              <>
                <tr className="ws-inv-steprow"><th scope="rowgroup" colSpan={COLS}>Not at a step yet<span className="ws-noimpact">move each to the step that uses it</span></th></tr>
                {result.unallocated.map((i) => <Row key={`${i.inputId}:${i.quantity}`} i={i} line={lines.get(i.inputId) ?? null} per={per} busy={busy} edit={edit} />)}
              </>
            )}
            {!entries.length && <tr><td colSpan={COLS} style={{ color: 'var(--ds-text-3)' }}>No steps yet. Add one on As made.</td></tr>}
          </tbody>
        </table>
      </section>
    </div>
  )
}
