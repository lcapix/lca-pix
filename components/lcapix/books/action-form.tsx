'use client'

// One form for one books write (V2 Phase 10a; interim, redesigned under D7).
// Its fields come from a list. The body is built from what was filled in:
// ids and numbers as numbers, money, dates and text as text, empty fields
// left out, nested by a dotted name ("financing.amount"). Repeating lines (a
// bill's lines, a payment's allocations) add and remove rows. The route's own
// answer is shown: its refusal in its words, or what was done. Only the button
// sends the form; Enter in a field does not.

import { useContext, useId, useMemo, useState, type ReactNode } from 'react'
import { erpLocked } from '@/lib/ledger/erp-lock'
import { BooksErpContext } from './books-frame'
import { Button, SavedLine } from '@/components/lcapix/ds'
import { apiRequest } from '@/lib/api-client'
import { useBooksAction } from './use-books-action'
import { useBooksApi } from './use-books-api'

export interface Opt {
  value: string
  label: string
}

export interface FieldDef {
  /** Where it goes in the body; a dotted name nests it ("financing.amount"). */
  name: string
  label: string
  /** id: a choice sent as a number; list: comma-separated words sent as an array. */
  kind?: 'text' | 'date' | 'money' | 'number' | 'select' | 'id' | 'checkbox' | 'textarea' | 'list'
  options?: ReadonlyArray<Opt>
  required?: boolean
  hint?: ReactNode
  initial?: string
  placeholder?: string
  width?: number
}

export interface LinesDef {
  name: string
  label: string
  fields: FieldDef[]
  /** Rows shown at first (at least one). */
  min?: number
}

type Values = Record<string, string>

function setPath(target: Record<string, unknown>, name: string, value: unknown) {
  const parts = name.split('.')
  let at = target
  for (const p of parts.slice(0, -1)) at = (at[p] ??= {}) as Record<string, unknown>
  at[parts[parts.length - 1]] = value
}

/** The values as the route takes them, or the first thing wrong with them. */
function build(fields: FieldDef[], values: Values, where = ''): { body: Record<string, unknown> } | { error: string } {
  const body: Record<string, unknown> = {}
  for (const f of fields) {
    const raw = (values[f.name] ?? '').trim()
    const kind = f.kind ?? 'text'
    if (kind === 'checkbox') {
      setPath(body, f.name, raw === 'true')
      continue
    }
    if (raw === '') {
      if (f.required) return { error: `${where}${f.label}: needed.` }
      continue
    }
    if (kind === 'number' || kind === 'id') {
      const n = Number(raw)
      if (!Number.isFinite(n)) return { error: `${where}${f.label}: a number.` }
      setPath(body, f.name, n)
    } else if (kind === 'list') {
      setPath(
        body,
        f.name,
        raw.split(',').map((s) => s.trim()).filter(Boolean),
      )
    } else {
      setPath(body, f.name, raw)
    }
  }
  return { body }
}

const initialOf = (fields: FieldDef[]): Values => Object.fromEntries(fields.map((f) => [f.name, f.initial ?? '']))

function ActionFormBody({
  title,
  fields,
  lines,
  submitLabel,
  url,
  method = 'POST',
  shape,
  onDone,
  onCancel,
  note,
  extra,
}: {
  title?: ReactNode
  fields: FieldDef[]
  lines?: LinesDef
  submitLabel: string
  url: string
  method?: 'POST' | 'PUT' | 'PATCH'
  /** Last changes to the body before it is sent. */
  shape?: (body: Record<string, unknown>) => unknown
  /** After the route took it: what to say was done (and reload what shows it). */
  onDone?: (answer: any, body: any) => string | void | Promise<string | void>
  onCancel?: () => void
  note?: ReactNode
  /** More of the form, under its fields (a box a page fills itself). */
  extra?: ReactNode
}) {
  const [values, setValues] = useState<Values>(() => initialOf(fields))
  const [rows, setRows] = useState<Values[]>(() => (lines ? Array.from({ length: Math.max(1, lines.min ?? 1) }, () => initialOf(lines.fields)) : []))
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const action = useBooksAction()
  const formId = useId()

  const submit = async () => {
    setProblem(null)
    setDone(null)
    const head = build(fields, values)
    if ('error' in head) return setProblem(head.error)
    const body = head.body
    if (lines) {
      const built: unknown[] = []
      for (const [i, r] of rows.entries()) {
        if (Object.values(r).every((v) => v.trim() === '' || v === 'false')) continue
        const b = build(lines.fields, r, `Line ${i + 1}, `)
        if ('error' in b) return setProblem(b.error)
        built.push(b.body)
      }
      if (built.length === 0 && (lines.min ?? 1) > 0) return setProblem(`${lines.label}: at least one.`)
      if (built.length) body[lines.name] = built
    }
    const sent = shape ? shape(body) : body
    const r = await action.run(url, method, sent)
    if (!r.ok) return
    // Cleared as soon as it is taken, before the lists are read again: a next entry already being typed is not wiped.
    setValues(initialOf(fields))
    if (lines) setRows(Array.from({ length: Math.max(1, lines.min ?? 1) }, () => initialOf(lines.fields)))
    const said = onDone ? await onDone(r.body, sent) : undefined
    setDone(said || 'Done.')
  }

  return (
    <form
      className="ds-card ds-card-pad"
      style={{ marginTop: 8 }}
      aria-labelledby={title ? `${formId}-title` : undefined}
      aria-label={title ? undefined : submitLabel}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      // Enter in a field does not send the form: only its button does (Shreya, 2026-11-01).
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault()
      }}
    >
      {title && (
        <h3 id={`${formId}-title`} style={{ margin: '0 0 4px', fontSize: 15 }}>
          {title}
        </h3>
      )}
      {note && <p style={{ margin: '0 0 8px', color: 'var(--ds-text-2)', fontSize: 13, maxWidth: 720 }}>{note}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        {fields.map((f) => (
          <FieldInput key={f.name} f={f} value={values[f.name] ?? ''} onChange={(v) => setValues((cur) => ({ ...cur, [f.name]: v }))} />
        ))}
      </div>
      {lines && (
        <fieldset style={{ border: 0, padding: 0, margin: '12px 0 0' }}>
          <legend className="ds-label" style={{ marginBottom: 4 }}>
            {lines.label}
          </legend>
          {rows.map((r, i) => (
            <div key={i} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12, padding: '8px 0', borderTop: i ? '1px solid var(--ds-line-soft)' : undefined }}>
              {lines.fields.map((f) => (
                <FieldInput
                  key={f.name}
                  f={{ ...f, label: f.label }}
                  prefix={`${lines.label}, row ${i + 1}: `}
                  value={r[f.name] ?? ''}
                  onChange={(v) => setRows((cur) => cur.map((x, j) => (j === i ? { ...x, [f.name]: v } : x)))}
                />
              ))}
              {rows.length > 1 && (
                <Button type="button" size="small" onClick={() => setRows((cur) => cur.filter((_, j) => j !== i))} aria-label={`Remove row ${i + 1}`}>
                  Remove
                </Button>
              )}
            </div>
          ))}
          <Button type="button" size="small" onClick={() => setRows((cur) => [...cur, initialOf(lines.fields)])}>
            Add a row
          </Button>
        </fieldset>
      )}
      {extra}
      {(problem || action.error) && (
        <p role="alert" style={{ color: 'var(--ds-error)', margin: '12px 0 0' }}>
          {problem ?? action.error}
        </p>
      )}
      {done && <SavedLine>{done}</SavedLine>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button type="submit" variant="primary" busy={action.busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

/** One labelled field, as the forms here draw it; `prefix` names it within a repeated row for screen readers. */
export function FieldInput({ f, value, onChange, prefix = '' }: { f: FieldDef; value: string; onChange: (v: string) => void; prefix?: string }) {
  const id = useId()
  const kind = f.kind ?? 'text'
  const label = `${f.label}${f.required ? '' : ' (optional)'}`
  if (kind === 'checkbox') {
    return (
      <label htmlFor={id} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, minHeight: 36 }}>
        <input id={id} type="checkbox" checked={value === 'true'} onChange={(e) => onChange(e.target.checked ? 'true' : 'false')} aria-label={prefix ? `${prefix}${f.label}` : undefined} />
        {f.label}
      </label>
    )
  }
  const common = {
    id,
    className: kind === 'money' || kind === 'number' ? 'ds-input ds-mono' : 'ds-input',
    value,
    'aria-label': prefix ? `${prefix}${f.label}` : undefined,
    required: f.required,
    placeholder: f.placeholder,
    style: { width: f.width ?? (kind === 'textarea' ? 360 : kind === 'select' || kind === 'id' ? 220 : kind === 'date' ? 160 : kind === 'money' || kind === 'number' ? 130 : 200) },
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
      <label htmlFor={id} className="ds-label" style={{ margin: 0 }}>
        {label}
      </label>
      {kind === 'select' || kind === 'id' ? (
        <select {...common} onChange={(e) => onChange(e.target.value)}>
          <option value="">{f.required ? 'Choose…' : 'Not chosen'}</option>
          {(f.options ?? []).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      ) : kind === 'textarea' ? (
        <textarea {...common} rows={3} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input
          {...common}
          type={kind === 'date' ? 'date' : 'text'}
          inputMode={kind === 'money' || kind === 'number' ? 'decimal' : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {f.hint && <span style={{ fontSize: 12, color: 'var(--ds-text-3)', maxWidth: 260 }}>{f.hint}</span>}
    </div>
  )
}

/**
 * A file sent to a books route with its fields (a bank statement, a Green
 * Button bill, a payroll journal): multipart, as the route reads it. `parts`
 * turns the filled-in values into the form's text parts (a column map as JSON).
 */
export function UploadForm({
  title,
  note,
  url,
  accept,
  fields,
  parts,
  submitLabel,
  onDone,
  onCancel,
}: {
  title: ReactNode
  note?: ReactNode
  url: string
  accept?: string
  fields: FieldDef[]
  parts?: (values: Values) => Record<string, string>
  submitLabel: string
  onDone?: (answer: any) => string | void | Promise<string | void>
  onCancel?: () => void
}) {
  const [values, setValues] = useState<Values>(() => initialOf(fields))
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const fileId = useId()
  const submit = async () => {
    setProblem(null)
    setDone(null)
    if (!file) return setProblem('Choose a file.')
    for (const f of fields) if (f.required && !(values[f.name] ?? '').trim()) return setProblem(`${f.label}: needed.`)
    const fd = new FormData()
    fd.append('file', file)
    const named = parts ? parts(values) : Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ''))
    for (const [k, v] of Object.entries(named)) fd.append(k, v)
    setBusy(true)
    try {
      const res = await apiRequest(url, { method: 'POST', body: fd })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) return setProblem(String(body?.error ?? `The books did not take it (${res.status}).`))
      const said = onDone ? await onDone(body) : undefined
      setDone(said || 'Done.')
      setFile(null)
      setValues(initialOf(fields))
    } catch (e: any) {
      setProblem(String(e?.message ?? 'The books did not answer.'))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      className="ds-card ds-card-pad"
      style={{ marginTop: 8 }}
      aria-label={typeof title === 'string' ? title : submitLabel}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') e.preventDefault()
      }}
    >
      <h3 style={{ margin: '0 0 4px', fontSize: 15 }}>{title}</h3>
      {note && <p style={{ margin: '0 0 8px', color: 'var(--ds-text-2)', fontSize: 13, maxWidth: 720 }}>{note}</p>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={fileId} className="ds-label" style={{ margin: 0 }}>
            File
          </label>
          <input id={fileId} type="file" accept={accept} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </div>
        {fields.map((f) => (
          <FieldInput key={f.name} f={f} value={values[f.name] ?? ''} onChange={(v) => setValues((cur) => ({ ...cur, [f.name]: v }))} />
        ))}
      </div>
      {problem && (
        <p role="alert" style={{ color: 'var(--ds-error)', margin: '12px 0 0' }}>
          {problem}
        </p>
      )}
      {done && <SavedLine>{done}</SavedLine>}
      <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
        <Button type="submit" variant="primary" busy={busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button type="button" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  )
}

/** A route's list as choices for a field: `key` names the list in the answer. */
export function useOptions<T>(url: string | null, key: string, opt: (x: T) => Opt) {
  const r = useBooksApi<Record<string, T[]>>(url)
  const options = useMemo(() => ((r.data?.[key] as T[] | undefined) ?? []).map(opt), [r.data, key]) // eslint-disable-line react-hooks/exhaustive-deps
  return { options, reload: r.reload, data: r.data }
}

/**
 * A change the books take through one of their routes. A company that keeps its books in an ERP makes the ERP's
 * changes there (plan 08 P4, lib/ledger/erp-lock.ts): the form says so instead of being offered.
 */
export function ActionForm(props: Parameters<typeof ActionFormBody>[0]) {
  const erp = useContext(BooksErpContext)
  if (erp && erpLocked(props.url)) return <p className="ds-hint" style={{ margin: '8px 0' }}>{props.title ? <>{props.title}: </> : null}made in {erp}, read here.</p>
  return <ActionFormBody {...props} />
}
