'use client'

// What the Suppliers and Connections places share: a list with a form or a detail beside it (under it on a phone), a
// named box, a value shown to be copied, and the warning when a half-filled form is left.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/lcapix/ds'

export function Beside({ children, side }: { children: ReactNode; side?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, alignItems: 'flex-start' }}>
      <div style={{ flex: '1 1 560px', minWidth: 0, maxWidth: '100%', display: 'grid', gap: 16 }}>{children}</div>
      {side ? <div style={{ flex: '1 1 340px', minWidth: 0, maxWidth: '100%' }}>{side}</div> : null}
    </div>
  )
}

export function SideCard({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const id = useId(), card = useRef<HTMLElement>(null), head = useRef<HTMLHeadingElement>(null)
  // On a narrow screen it opens under the list: bring it to the person who asked for it.
  useEffect(() => {
    head.current?.focus({ preventScroll: true })
    if ((card.current?.getBoundingClientRect().top ?? 0) > window.innerHeight * 0.5) card.current?.scrollIntoView({ block: 'start' })
  }, [])
  return (
    <section ref={card} className="ds-card ds-sec" aria-labelledby={id} style={{ scrollMarginTop: 160 }}>
      <div className="ds-sec-head"><h2 ref={head} tabIndex={-1} style={{ outline: 'none' }} className="ds-sec-title" id={id}>{title}</h2><span className="ds-sec-aside"><button type="button" className="ds-link" onClick={onClose}>Close</button></span></div>
      <div className="ds-sec-body" style={{ display: 'grid', gap: 14 }}>{children}</div>
    </section>
  )
}

/** One box of a form with its name above it. Enter never saves. */
export function Box({ label, hint, children }: { label: string; hint?: ReactNode; children: (ids: { id: string; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId(), said = hint ? `${id}-hint` : undefined
  return (
    <div style={{ display: 'grid', gap: 4, fontSize: 13, minWidth: 0 }}>
      <label htmlFor={id} style={{ color: 'var(--ds-text-2)' }}>{label}</label>
      {children({ id, 'aria-describedby': said })}
      {hint ? <span id={said} style={{ fontSize: 12, color: 'var(--ds-text-3)' }}>{hint}</span> : null}
    </div>
  )
}
export const noEnter = (e: React.KeyboardEvent) => { if (e.key === 'Enter') e.preventDefault() }
export function TextBox({ label, hint, value, onChange, type = 'text', placeholder, max = 500, auto = 'off' }: { label: string; hint?: ReactNode; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; max?: number; auto?: string }) {
  return (
    <Box label={label} hint={hint}>
      {(ids) => <input {...ids} className="ds-input" style={{ width: '100%', minWidth: 0 }} type={type} value={value} maxLength={type === 'date' ? undefined : max} placeholder={placeholder} autoComplete={auto} onChange={(e) => onChange(e.target.value)} onKeyDown={noEnter} />}
    </Box>
  )
}
export function ChooseBox({ label, hint, value, onChange, options, none }: { label: string; hint?: ReactNode; value: string; onChange: (v: string) => void; options: ReadonlyArray<readonly [string, string]>; none?: string }) {
  return (
    <Box label={label} hint={hint}>
      {(ids) => <select {...ids} className="ds-input" style={{ width: '100%', minWidth: 0 }} value={value} onChange={(e) => onChange(e.target.value)}>
        {none ? <option value="">{none}</option> : null}
        {options.map(([v, words]) => <option key={v} value={v}>{words}</option>)}
      </select>}
    </Box>
  )
}

/** A value to hand on: shown whole, selected when touched, copied by its button. */
export function CopyLine({ label, value, verb }: { label: string; value: string; verb: string }) {
  const [done, setDone] = useState(false)
  return (
    <Box label={label}>
      {(ids) => <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
        <input {...ids} className="ds-input" style={{ flex: '1 1 200px', minWidth: 0 }} readOnly value={value} onFocus={(e) => e.currentTarget.select()} />
        <Button size="small" onClick={(e) => { e.preventDefault(); navigator.clipboard?.writeText(value).then(() => setDone(true)).catch(() => setDone(false)) }}>{verb}</Button>
        {done ? <span role="status" style={{ fontSize: 12 }}>Copied</span> : null}
      </span>}
    </Box>
  )
}

/** Leaving with something typed asks first: closing the page, a link to another page of the app, or another tab of this one. */
export function useHold(on: boolean) {
  useEffect(() => {
    if (!on) return
    const hold = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    const go = (e: MouseEvent) => {
      const at = (e.target as Element | null)?.closest?.('a[href], [role="tab"]')
      if (!at || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const stays = at instanceof HTMLAnchorElement ? (at.target && at.target !== '_self') || at.hasAttribute('download') || at.origin !== location.origin || (at.pathname === location.pathname && !!at.hash) : at.getAttribute('aria-selected') === 'true'
      if (stays || window.confirm('What you entered is not saved. Leave it anyway?')) return
      e.preventDefault(); e.stopPropagation()
    }
    window.addEventListener('beforeunload', hold)
    // Before the link's or the tab's own handler, which would already have left.
    document.addEventListener('click', go, true)
    return () => { window.removeEventListener('beforeunload', hold); document.removeEventListener('click', go, true) }
  }, [on])
}

export const dayWords = (v: string | null | undefined) => (v ? new Date(/^\d{4}-\d{2}-\d{2}$/.test(v) ? `${v}T12:00:00Z` : v).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', ...(/^\d{4}-\d{2}-\d{2}$/.test(v) ? { timeZone: 'UTC' } : {}) }) : 'not known')
/** A figure for reading, from its exact text: thousands separated, four figures below one. */
export const figure = (v: string) => { const n = Number(v); return n.toLocaleString('en-US', Math.abs(n) >= 1 || n === 0 ? { maximumFractionDigits: 3 } : { maximumSignificantDigits: 4 }) }
export const UNIT_WORDS: Record<string, string> = { kg: 'kilogram', L: 'liter', kWh: 'kilowatt hour', piece: 'piece', m2: 'square meter', m3: 'cubic meter', t: 'metric ton', lb: 'pound', gal: 'gallon' }
export const unitWords = (u: string) => UNIT_WORDS[u] ?? u
/** "per 1 kg" reads as "per kilogram"; any other amount keeps it. */
export const per = (amount: string, unit: string) => (Number(amount) === 1 ? `per ${unitWords(unit)}` : `per ${figure(amount)} ${unit === 'piece' ? 'pieces' : unit}`)
